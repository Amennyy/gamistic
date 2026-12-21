#include "GameModes/PFGameState.h"

#include "Net/UnrealNetwork.h"

APFGameState::APFGameState()
{
	bReplicates = true;
}

void APFGameState::GetLifetimeReplicatedProps(TArray<FLifetimeProperty>& OutLifetimeProps) const
{
	Super::GetLifetimeReplicatedProps(OutLifetimeProps);
	DOREPLIFETIME(APFGameState, MatchState);
	DOREPLIFETIME(APFGameState, HaldenScore);
	DOREPLIFETIME(APFGameState, VarkaanScore);
	DOREPLIFETIME(APFGameState, MatchTimeLeft);
	DOREPLIFETIME(APFGameState, ScoreLimit);
}

int32 APFGameState::GetScoreFor(EPFTeam Team) const
{
	switch (Team)
	{
	case EPFTeam::Halden:	return HaldenScore;
	case EPFTeam::Varkaan:	return VarkaanScore;
	default:				return 0;
	}
}

FText APFGameState::GetTimeLeftText() const
{
	const int32 Total = FMath::Max(0, FMath::CeilToInt(MatchTimeLeft));
	return FText::FromString(FString::Printf(TEXT("%02d:%02d"), Total / 60, Total % 60));
}

void APFGameState::OnRep_MatchState()
{
	OnMatchStateChanged.Broadcast(MatchState);
}

void APFGameState::AddScore(EPFTeam Team, int32 Amount)
{
	if (!HasAuthority())
	{
		return;
	}
	if (Team == EPFTeam::Halden)
	{
		HaldenScore += Amount;
	}
	else if (Team == EPFTeam::Varkaan)
	{
		VarkaanScore += Amount;
	}
}

void APFGameState::SetScores(int32 InHalden, int32 InVarkaan)
{
	if (HasAuthority())
	{
		HaldenScore = InHalden;
		VarkaanScore = InVarkaan;
	}
}
