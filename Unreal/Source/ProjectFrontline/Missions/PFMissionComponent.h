// PROJECT FRONTLINE - "Operation Blackout" objective framework.
//
// Missions are data, not code: designers add objectives to the component in the
// level (or spawn a mission asset) and gameplay systems report progress by
// objective type. The same pattern drives the web prototype's mission hooks.

#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "Core/PFTypes.h"
#include "PFMissionComponent.generated.h"

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FPFOnObjectiveUpdated, int32, ObjectiveIndex, int32, Progress);
DECLARE_DYNAMIC_MULTICAST_DELEGATE(FPFOnMissionCompleted);

USTRUCT(BlueprintType)
struct FPFObjective
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	EPFObjectiveType Type = EPFObjectiveType::ReachLocation;

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FText Description;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, meta = (ClampMin = "1"))
	int32 Required = 1;

	UPROPERTY(BlueprintReadOnly)
	int32 Progress = 0;

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FVector Location = FVector::ZeroVector;

	/** Optional tag for interactables / targets that satisfy this objective. */
	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	FName TargetTag;

	UPROPERTY(EditAnywhere, BlueprintReadOnly)
	bool bOptional = false;

	UPROPERTY(BlueprintReadOnly)
	bool bComplete = false;
};

UCLASS(ClassGroup = (Frontline), meta = (BlueprintSpawnableComponent))
class PROJECTFRONTLINE_API UPFMissionComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UPFMissionComponent();

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Mission")
	FText MissionName;

	UPROPERTY(EditAnywhere, BlueprintReadOnly, Category = "Mission")
	TArray<FPFObjective> Objectives;

	UPROPERTY(BlueprintAssignable, Category = "Mission")
	FPFOnObjectiveUpdated OnObjectiveUpdated;

	UPROPERTY(BlueprintAssignable, Category = "Mission")
	FPFOnMissionCompleted OnMissionCompleted;

	/** Server only: current objective the HUD should highlight. */
	UFUNCTION(BlueprintPure, Category = "Mission")
	int32 GetActiveObjectiveIndex() const;

	UFUNCTION(BlueprintPure, Category = "Mission")
	bool IsComplete() const;

	UFUNCTION(BlueprintCallable, Category = "Mission")
	int32 AddObjective(EPFObjectiveType Type, const FText& Description, int32 Required, FVector Location, FName TargetTag, bool bOptional);

	/** Gameplay code calls this; returns true when the objective finished. */
	UFUNCTION(BlueprintCallable, Category = "Mission")
	bool ReportProgress(EPFObjectiveType Type, int32 Amount, FName TargetTag);

	UFUNCTION(BlueprintCallable, Category = "Mission")
	void ResetMission();

protected:
	void EvaluateCompletion();
};
