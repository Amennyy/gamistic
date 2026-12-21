// PROJECT FRONTLINE - data-driven firearm definition.
// Every field mirrors shared/weapons.js so the web prototype and the Unreal
// implementation stay tuned to the same numbers (see Unreal/Data/Weapons.csv).

#pragma once

#include "CoreMinimal.h"
#include "Engine/DataAsset.h"
#include "Core/PFTypes.h"
#include "PFWeaponDataAsset.generated.h"

class USoundBase;
class UStaticMesh;
class UAnimMontage;
class UNiagaraSystem;

UENUM(BlueprintType)
enum class EPFFireMode : uint8
{
	Single,
	Automatic,
	Burst
};

UCLASS(BlueprintType)
class PROJECTFRONTLINE_API UPFWeaponDataAsset : public UPrimaryDataAsset
{
	GENERATED_BODY()

public:
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Identity")
	FText DisplayName;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Identity")
	FText Role;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Identity")
	EPFFireMode FireMode = EPFFireMode::Automatic;

	/* ------------------------------ ballistics ----------------------------- */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics", meta = (ClampMin = "1"))
	float Damage = 25.f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics")
	float HeadshotMultiplier = 2.0f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics")
	float LimbMultiplier = 0.82f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics", meta = (ClampMin = "10"))
	float RoundsPerMinute = 640.f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics")
	float RangeStart = 4500.f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics")
	float RangeEnd = 14000.f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Ballistics", meta = (ClampMin = "0", ClampMax = "1"))
	float MinDamageScale = 0.62f;

	/* ------------------------------- handling ------------------------------ */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	int32 MagazineSize = 30;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	int32 ReserveAmmo = 180;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	float ReloadTime = 2.05f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	float ReloadEmptyTime = 2.6f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	float EquipTime = 0.42f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	float AdsTime = 0.2f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	float AdsFieldOfView = 58.f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Handling")
	bool bScoped = false;

	/* -------------------------------- spread ------------------------------- */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Accuracy")
	float HipSpreadDegrees = 1.9f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Accuracy")
	float AdsSpreadDegrees = 0.1f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Accuracy")
	float MovingSpreadPenalty = 1.2f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Accuracy")
	float AirborneSpreadDegrees = 4.5f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Accuracy")
	float BloomPerShot = 0.22f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Accuracy")
	float MaxBloom = 4.2f;

	/* -------------------------------- recoil ------------------------------- */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Recoil")
	TArray<FPFRecoilStep> RecoilPattern;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Recoil")
	float RecoilRecovery = 7.2f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Recoil")
	float HorizontalRecoilRandom = 0.12f;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Recoil")
	float ViewKick = 0.9f;

	/* --------------------------------- audio ------------------------------- */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Audio")
	TObjectPtr<USoundBase> FireSound;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Audio")
	TObjectPtr<USoundBase> FireSoundDistant;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Audio")
	TObjectPtr<USoundBase> ReloadSound;

	/* -------------------------------- visuals ------------------------------ */
	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Visuals")
	TObjectPtr<UStaticMesh> FirstPersonMesh;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Visuals")
	TObjectPtr<UStaticMesh> ThirdPersonMesh;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Visuals")
	TObjectPtr<UAnimMontage> FireMontage;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Visuals")
	TObjectPtr<UAnimMontage> ReloadMontage;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Visuals")
	TObjectPtr<UNiagaraSystem> MuzzleFlash;

	UPROPERTY(EditDefaultsOnly, BlueprintReadOnly, Category = "Visuals")
	TObjectPtr<UNiagaraSystem> ImpactEffect;

	/** Seconds between shots, derived from RoundsPerMinute. */
	UFUNCTION(BlueprintPure, Category = "Weapon")
	float GetShotInterval() const { return 60.f / FMath::Max(1.f, RoundsPerMinute); }
};
